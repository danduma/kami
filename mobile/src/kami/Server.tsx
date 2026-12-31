import { useEffect, useState } from 'react'
import { AppState, StyleSheet, Text, View } from 'react-native'
import { loadEvery, loadRows, loadState, loadTitle, loadWork, type ServerLoad } from '../../../frontend/src/kami/load'
import { ApiError, type Controller } from '../api'
import { useLocale } from '../locale'
import { ink, muted, s } from '../ui'

const amber = '#d98a00', green = '#2f9e5b'
/** How busy the computer is that Kami runs on, read while the sheet is open. A server that does not tell has no such part. */
export function Server({ api }: { api: Controller }) {
  const { language } = useLocale(), [load, setLoad] = useState<ServerLoad>()
  useEffect(() => {
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const read = async () => {
      if (AppState.currentState === 'active') {
        try { const next = await api.serverLoad(abort.signal); if (!next?.memory) return; if (!abort.signal.aborted) setLoad(next) }
        catch (error) { if (error instanceof ApiError && error.status === 404) return }
      }
      if (!abort.signal.aborted) timer = setTimeout(read, loadEvery)
    }
    void read()
    return () => { abort.abort(); clearTimeout(timer) }
  }, [api])
  if (!load) return null
  return <View style={styles.server}>
    <Text accessibilityRole="header" style={styles.heading}>{loadTitle(language)}</Text>
    <View style={[s.row, { gap: 8 }]}><View style={[styles.dot, { backgroundColor: load.state === 'ok' ? green : amber }]} /><Text style={[s.meta, { flex: 1, color: ink }]}>{loadState(language, load)}</Text></View>
    {loadRows(load, language).map(row => <View key={row.key} accessible accessibilityLabel={row.label + ': ' + row.text} style={{ gap: 5 }}>
      <View style={styles.words}><Text style={s.meta}>{row.label}</Text><Text style={[s.meta, styles.amount]}>{row.text}</Text></View>
      <View style={styles.meter}><View style={[styles.filled, { width: `${Math.max(2, row.share * 100)}%` }, row.tight && { backgroundColor: amber }]} /></View></View>)}
    {load.work.length > 0 && <Text style={s.meta}>{loadWork(load, language).map(row => row.label + ' ' + row.text).join(' · ')}</Text>}
  </View>
}
const styles = StyleSheet.create({
  server: { gap: 10, paddingTop: 16, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#dfe2e6' }, heading: { color: ink, fontSize: 17, fontWeight: '600' },
  dot: { width: 8, height: 8, borderRadius: 4 }, words: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 }, amount: { color: ink, fontVariant: ['tabular-nums'] },
  meter: { height: 4, overflow: 'hidden', borderRadius: 2, backgroundColor: '#e2e4e7' }, filled: { height: 4, borderRadius: 2, backgroundColor: muted },
})
