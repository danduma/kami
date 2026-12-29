import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets, type EdgeInsets } from 'react-native-safe-area-context'
import { seenIn, timeLeft, triedIn, type Self, type SelfStore } from '../../../frontend/src/self/changes'
import { useSelf } from '../../../frontend/src/self/useSelf'
import { selfText } from '../../../frontend/src/self/words'
import { problem } from '../api'
import { useLocale } from '../locale'
import { accent, Button, edge, Hint, ink, wash } from '../ui'
import { phonePages } from './phonePages'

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
    {!!waiting && !away && <Tried self={self!} />}
    {!!waiting && !away && <View style={styles.buttons}>
      <View style={{ flex: 1 }}><Button label={selfText(language, 'back')} disabled={busy} onPress={() => void act(store.calls.back)} /></View>
      <View style={{ flex: 1 }}><Button primary label={selfText(language, 'keep')} disabled={busy} onPress={() => void act(() => store.calls.keep(recovery!.running))} /></View>
    </View>}
    {!!failed && <Hint error>{selfText(language, 'problem', failed)}</Hint>}
  </View>
}

/** What is different and where, seen from this app. It may still show its own pages, and then says why. */
function Tried({ self }: { self: Self }) {
  const { language } = useLocale(), shown = useSyncExternalStore(phonePages.subscribe, phonePages.get), change = triedIn(self)
  if (!change) return null
  const seen = seenIn(change, 'phone'), app = seen.app && selfText(language, seen.app), off = shown === 'asked' || shown === 'off'
  const why = ({ asked: 'pagesOff', off: 'pagesOff', getting: 'phoneGetting', waiting: 'phoneWaiting', another: 'phoneAnother', broken: 'phoneBroken', missing: 'phoneMissing' } as const)[shown as 'off']
  return <View style={{ gap: 4 }}><Text style={styles.words}><Text style={{ fontWeight: '600' }}>{change.title}</Text>{'\n'}
    {seen.at === 'nowhere' ? selfText(language, 'sameAll') : seen.at === 'elsewhere' ? selfText(language, 'seeThere', app + (seen.where ? ' – ' + seen.where : ''))
      : why ? selfText(language, why) : seen.where ? selfText(language, 'lookHere', seen.where) : selfText(language, 'differs')}</Text>
    {seen.at === 'here' && off && <Pressable accessibilityRole="button" hitSlop={8} onPress={() => void phonePages.choose(true)} style={({ pressed }) => ({ minHeight: 36, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}><Text style={[styles.words, { color: accent, fontWeight: '600' }]}>{selfText(language, 'showHere')}</Text></Pressable>}
  </View>
}

const styles = StyleSheet.create({
  bar: { gap: 8, paddingHorizontal: 16, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: edge, backgroundColor: wash },
  words: { color: ink, fontSize: 15, lineHeight: 21, textAlign: 'center', fontVariant: ['tabular-nums'] },
  buttons: { flexDirection: 'row', gap: 10 },
})
