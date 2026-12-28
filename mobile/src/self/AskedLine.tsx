import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Hammer, X } from 'lucide-react-native'
import { askedIn, isOver } from '../../../frontend/src/self/changes'
import { useSelf } from '../../../frontend/src/self/useSelf'
import { selfText } from '../../../frontend/src/self/words'
import { useLocale } from '../locale'
import { Appear } from '../motion'
import { ink, muted, s } from '../ui'

/** How far the changes are that the owner asked for in this chat. The work itself is in another one. */
export function AskedLine({ chat, onOpen }: { chat: string; onOpen: (chat: string) => void }) {
  const { language } = useLocale(), { store, self } = useSelf()
  return <>{askedIn(self, chat).slice(0, 2).map(change => {
    const title = change.title || change.request || '', state = selfText(language, change.state), open = self?.chat
    return <Appear key={change.id}><View testID="asked-line" style={styles.line}>
      <Pressable accessibilityRole={open ? 'button' : 'text'} accessibilityLabel={title + ': ' + state + (open ? '. ' + selfText(language, 'open') : '')} disabled={!open} onPress={() => onOpen(open!)} style={({ pressed }) => [styles.words, pressed && s.pressed]}>
        <Hammer size={15} color={muted} strokeWidth={1.75} /><Text numberOfLines={1} style={styles.title}>{title}</Text><Text style={styles.state}>{state}</Text>
      </Pressable>
      {isOver(change) && <Pressable accessibilityRole="button" accessibilityLabel={selfText(language, 'hide')} hitSlop={6} onPress={() => { void store?.calls.edit(change.id, 'hide').then(store.refresh, () => {}) }} style={({ pressed }) => [styles.hide, pressed && s.pressed]}><X size={16} color={muted} /></Pressable>}
    </View></Appear>
  })}</>
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 6, marginBottom: 8, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, borderColor: '#d1d4d8', backgroundColor: '#f5f5f6' },
  words: { flex: 1, minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 14 },
  title: { flex: 1, color: muted, fontSize: 14, lineHeight: 19 }, state: { color: ink, fontSize: 14, lineHeight: 19, fontWeight: '600' },
  hide: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
})
