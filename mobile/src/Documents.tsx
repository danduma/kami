import { useCallback, useState } from 'react'
import { ActivityIndicator, AppState, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { MessageCircle } from 'lucide-react-native'
import { documentContent, documentMessage, type DocumentsPage, type KamiDocument } from '../../frontend/src/documents/documents'
import { useDocuments } from '../../frontend/src/documents/useDocuments'
import { byTopic } from '../../frontend/src/topics/filter'
import { PageTop } from './board/Board'
import type { Controller } from './api'
import { FileIcon } from './FileIcon'
import { formatSize, shareDownload } from './library'
import { useLocale } from './locale'
import { TopicFilter } from './topics/TopicFilter'
import { Button, edge, Hint, IconButton, ink, muted, s } from './ui'

const awake = () => AppState.currentState === 'active'
type Props = { api: Controller; active: boolean; topInset: number; bottomInset: number; chatTitle: (id: string) => string | undefined; onChat: (id: string) => void; ask: (text: string) => void }

/** What Kami made, from every chat, the newest first. A tap opens a file in another app. */
export function Documents({ api, active, topInset, bottomInset, chatTitle, onChat, ask }: Props) {
  const { t, language } = useLocale()
  const read = useCallback((path: string, init?: RequestInit) => api.request<DocumentsPage>(path, init), [api])
  const { documents, error, load, more, loadingMore } = useDocuments(read, awake, active)
  const [topic, setTopic] = useState<string>(), [pulling, setPulling] = useState(false)
  const [busy, setBusy] = useState(''), [failed, setFailed] = useState('')
  async function open(item: KamiDocument) {
    if (busy) return
    setBusy(item.id); setFailed('')
    try { await shareDownload(api.profile.server + documentContent(item.id), api.headers, item.name) }
    catch { setFailed(item.id) } finally { setBusy('') }
  }
  const rows = byTopic(documents ?? [], topic)
  return <View style={{ flex: 1, backgroundColor: '#fff' }}>
    <ScrollView contentContainerStyle={[styles.page, { paddingBottom: bottomInset + 20 }]}
      refreshControl={<RefreshControl refreshing={pulling} progressViewOffset={topInset + 60} onRefresh={() => { setPulling(true); void load().finally(() => setPulling(false)) }} />}>
      <PageTop title="Documents" topInset={topInset} />
      <TopicFilter topic={topic} onTopic={setTopic} />
      <Hint error>{t(error)}</Hint>
      {!!error && <Button label={t('Retry')} onPress={() => void load()} />}
      {!documents ? !error && <ActivityIndicator color={muted} /> : <>
        {!rows.length && <Text style={styles.detail}>{t(topic ? 'No documents in this topic yet.' : 'Nothing here yet. Files that Kami makes for you appear here.')}</Text>}
        <View>{rows.map(item => {
          const chat = item.chat && (chatTitle(item.chat) || item.chatTitle || t('Open chat'))
          return <View key={item.id} style={styles.row}>
            <Pressable accessibilityRole="button" accessibilityLabel={item.name} accessibilityState={{ busy: busy === item.id }} onPress={() => void open(item)} style={({ pressed }) => [styles.open, pressed && s.pressed]}>
              {busy === item.id ? <View style={styles.wait}><ActivityIndicator color={muted} /></View> : <FileIcon name={item.name} size={36} />}
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text numberOfLines={1} style={styles.name}>{item.name}</Text>
                {!!item.description && <Text numberOfLines={2} style={styles.detail}>{item.description}</Text>}
                <Text style={s.meta}>{new Date(item.updatedAt).toLocaleString(language, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + ' · ' + formatSize(item.size)}</Text>
                {failed === item.id && <Hint error>{t('File unavailable.')}</Hint>}
              </View>
            </Pressable>
            <View style={styles.side}>
              <IconButton label={t('Discuss') + ': ' + item.name} onPress={() => ask(documentMessage(item))}><MessageCircle size={19} color={muted} /></IconButton>
            </View>
            {!!chat && <Pressable accessibilityRole="link" accessibilityLabel={t('Open chat') + ': ' + chat} hitSlop={8} onPress={() => onChat(item.chat!)} style={styles.chat}><Text numberOfLines={1} style={[s.caption, { color: ink }]}>{chat}</Text></Pressable>}
          </View>
        })}</View>
        {more && <Button label={t(loadingMore ? 'Loading…' : 'Load more')} onPress={() => { if (!loadingMore) void more() }} />}
      </>}
    </ScrollView>
  </View>
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: 20, gap: 16, width: '100%', maxWidth: 620, alignSelf: 'center', flexGrow: 1 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', paddingVertical: 10, borderBottomColor: edge, borderBottomWidth: StyleSheet.hairlineWidth },
  open: { flex: 1, minWidth: 0, minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 14 },
  wait: { width: 36, alignItems: 'center' }, side: { flexShrink: 0 },
  chat: { flexBasis: '100%', paddingLeft: 50, minHeight: 32, justifyContent: 'center' },
  name: { color: ink, fontSize: 16, lineHeight: 22, fontWeight: '600' },
  detail: { color: muted, fontSize: 15, lineHeight: 21 },
})
