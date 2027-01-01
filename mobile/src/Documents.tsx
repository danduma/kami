import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, AppState, Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { MessageCircle } from 'lucide-react-native'
import { documentContent, documentLink, documentMessage, locationNames, type DocumentsPage, type KamiDocument } from '../../frontend/src/documents/documents'
import { openDocument, opensHere } from '../../frontend/src/documents/open'
import { documentTitle } from '../../frontend/src/documents/text'
import { useDocuments } from '../../frontend/src/documents/useDocuments'
import { byTopic } from '../../frontend/src/topics/filter'
import { PageTop } from './board/Board'
import type { Controller } from './api'
import { TopicChips } from './AppTopic'
import { useChief } from './Bit'
import { FileIcon } from './FileIcon'
import { formatSize, shareDownload } from './library'
import { useLocale } from './locale'
import { TopicFilter } from './topics/TopicFilter'
import { Button, edge, Hint, IconButton, ink, muted, s } from './ui'

const awake = () => AppState.currentState === 'active'
type Props = { api: Controller; active: boolean; topInset: number; bottomInset: number; chatTitle: (id: string) => string | undefined; onChat: (id: string) => void; ask: (text: string) => void; onConnections: () => void }

/** What Kami made and the files of connected accounts, the newest first. A tap opens what Kami can show, and other files in another app. */
export function Documents({ api, active, topInset, bottomInset, chatTitle, onChat, ask, onConnections }: Props) {
  const { t, language } = useLocale(), { called } = useChief()
  const [place, setPlace] = useState('')
  const read = useCallback((path: string, init?: RequestInit) => api.request<DocumentsPage>(path, init), [api])
  const { documents, locations, error, load, more, loadingMore } = useDocuments(read, place, awake, active, useCallback((path: string) => api.last<DocumentsPage>(path), [api]))
  const [topic, setTopic] = useState<string>(), [pulling, setPulling] = useState(false)
  const [busy, setBusy] = useState(''), [failed, setFailed] = useState('')
  async function open(item: KamiDocument) {
    if (busy) return
    setBusy(item.id); setFailed('')
    try { if (item.location) await Linking.openURL(documentLink(item)!); else if (opensHere(item)) openDocument(item); else await shareDownload(api.profile.server + documentContent(item.id), api.headers, item.name) }
    catch { setFailed(item.id) } finally { setBusy('') }
  }
  const names = locationNames(locations ?? []), location = locations?.find(row => row.id === place)
  // Its account was disconnected.
  useEffect(() => { if (locations && place && place !== 'all' && !location) setPlace('') }, [locations, place, location])
  const rows = place ? documents ?? [] : byTopic(documents ?? [], topic)
  const troubled = (locations ?? []).filter(row => row.problem && (place === 'all' || place === row.id))
  return <View style={{ flex: 1, backgroundColor: '#fff' }}>
    <ScrollView contentContainerStyle={[styles.page, { paddingBottom: bottomInset + 20 }]}
      refreshControl={<RefreshControl refreshing={pulling} progressViewOffset={topInset + 60} onRefresh={() => { setPulling(true); void load().finally(() => setPulling(false)) }} />}>
      <PageTop title="Documents" topInset={topInset} />
      {!!locations?.length && <TopicChips label={t('Show documents from')} items={[{ slug: '', title: t('Made by {name}', { name: called }) }, { slug: 'all', title: t('All') }, ...[...names].map(([slug, title]) => ({ slug, title }))]} chosen={place} onChoose={setPlace} />}
      {!place && <TopicFilter topic={topic} onTopic={setTopic} />}
      {troubled.map(row => <View key={row.id} style={{ gap: 8 }}><Hint error>{t('{name} could not be updated.', { name: names.get(row.id)! })}</Hint><Button label={t('Connections')} onPress={onConnections} /></View>)}
      <Hint error>{t(error)}</Hint>
      {!!error && <Button label={t('Retry')} onPress={() => void load()} />}
      {!documents ? !error && <ActivityIndicator color={muted} /> : <>
        {!rows.length && <Text style={styles.detail}>{t(place ? location?.updating ? 'Updating…' : 'No files here yet.' : topic ? 'No documents in this topic yet.' : 'Nothing here yet. Files that Kami makes for you appear here.')}</Text>}
        <View>{rows.map(item => {
          const chat = item.chat && (chatTitle(item.chat) || item.chatTitle || t('Open chat'))
          return <View key={item.id} style={styles.row}>
            <Pressable accessibilityRole={item.location ? 'link' : 'button'} disabled={!!item.location && !documentLink(item)} accessibilityLabel={item.name} accessibilityState={{ busy: busy === item.id }} onPress={() => void open(item)} style={({ pressed }) => [styles.open, pressed && s.pressed]}>
              {busy === item.id ? <View style={styles.wait}><ActivityIndicator color={muted} /></View> : <FileIcon name={item.name} size={36} />}
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text numberOfLines={1} style={styles.name}>{item.location ? item.name : documentTitle(item.name)}</Text>
                {!!item.description && <Text numberOfLines={2} style={styles.detail}>{item.description}</Text>}
                <Text numberOfLines={2} style={s.meta}>{[item.location && names.get(item.location), item.author, item.updatedAt ? new Date(item.updatedAt).toLocaleString(language, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '', item.size !== undefined && formatSize(item.size)].filter(Boolean).join(' · ')}</Text>
                {failed === item.id && <Hint error>{t('File unavailable.')}</Hint>}
              </View>
            </Pressable>
            <View style={styles.side}>
              <IconButton label={t('Discuss') + ': ' + item.name} onPress={() => ask(documentMessage(item, names.get(item.location ?? '')))}><MessageCircle size={19} color={muted} /></IconButton>
            </View>
            {!!chat && <Pressable accessibilityRole="link" accessibilityLabel={t('Open chat') + ': ' + chat} hitSlop={8} onPress={() => onChat(item.chat!)} style={styles.chat}><Text numberOfLines={1} style={[s.caption, { color: ink }]}>{chat}</Text></Pressable>}
          </View>
        })}</View>
        {more && <Button label={t(loadingMore ? 'Loading…' : 'Load more')} onPress={() => { if (!loadingMore) void more() }} />}
        {locations && !locations.length && <Button label={t('Connect Google Drive or OneDrive')} onPress={onConnections} />}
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
