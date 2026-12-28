import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets, type EdgeInsets } from 'react-native-safe-area-context'
import { timeLeft, type SelfStore } from '../../../frontend/src/self/changes'
import { useSelf } from '../../../frontend/src/self/useSelf'
import { selfText } from '../../../frontend/src/self/words'
import { problem } from '../api'
import { useLocale } from '../locale'
import { Button, edge, Hint, ink, wash } from '../ui'

/** What is left of the screen's edges below the bar, which takes the room at the top for itself. */
export function useBelowKeepBar(store: SelfStore, inset: EdgeInsets) {
  const { self } = useSyncExternalStore(store.subscribe, store.get), shown = !!(self?.recovery?.waiting || self?.recovery?.phase)
  return useMemo(() => shown ? { ...inset, top: 0 } : inset, [shown, inset])
}

/** A changed Kami goes away again unless the owner keeps it, so this is on every page. It takes its own
 *  room above the page, because the changed Kami is to be tried meanwhile. */
export function KeepBar() {
  const { language } = useLocale(), { store, self, error } = useSelf(), inset = useSafeAreaInsets()
  const [left, setLeft] = useState(''), [busy, setBusy] = useState(false), [failed, setFailed] = useState('')
  const recovery = self?.recovery, waiting = recovery?.waiting, until = waiting?.until, away = !!recovery?.phase || error
  useEffect(() => {
    if (!until) return
    const look = () => setLeft(timeLeft(until, Date.now(), count => selfText(language, 'minutes', count)))
    look()
    const timer = setInterval(look, 1000)
    return () => clearInterval(timer)
  }, [until, language])
  useEffect(() => { if (!waiting) { setBusy(false); setFailed('') } }, [waiting])
  if (!store || !waiting && !recovery?.phase) return null
  async function act(what: () => Promise<unknown>) {
    setBusy(true); setFailed('')
    try { await what(); await store!.refresh() } catch (reason) { setFailed(problem(reason)); setBusy(false) }
  }
  return <View testID="keep-bar" style={[styles.bar, { paddingTop: inset.top + 10 }]}>
    <Text accessibilityLiveRegion="none" style={styles.words}>{away ? selfText(language, 'restarting') : selfText(language, 'trying', left)}</Text>
    {!!waiting && !away && <View style={styles.buttons}>
      <View style={{ flex: 1 }}><Button label={selfText(language, 'back')} disabled={busy} onPress={() => void act(store.calls.back)} /></View>
      <View style={{ flex: 1 }}><Button primary label={selfText(language, 'keep')} disabled={busy} onPress={() => void act(() => store.calls.keep(recovery!.running))} /></View>
    </View>}
    {!!failed && <Hint error>{selfText(language, 'problem', failed)}</Hint>}
  </View>
}

const styles = StyleSheet.create({
  bar: { gap: 8, paddingHorizontal: 16, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: edge, backgroundColor: wash },
  words: { color: ink, fontSize: 15, lineHeight: 21, textAlign: 'center', fontVariant: ['tabular-nums'] },
  buttons: { flexDirection: 'row', gap: 10 },
})
