import { useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react'
import { PanResponder, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CornerDownLeft, Delete, Keyboard as KeyboardIcon } from 'lucide-react-native'
import { click, onPage, press, Typing, type BrowserInput, type BrowserPress } from '../../frontend/src/browser/hands'
import type { BrowserSession } from '../../frontend/src/browser/store'
import { browserText } from '../../frontend/src/browser/words'
import { useLocale } from './locale'
import { ink } from './ui'

type Act = (events: BrowserInput[]) => void
/** Lies over the picture while the owner uses the page: a tap presses, one finger scrolls. Two fingers still zoom. */
export function TakenPage({ session, act, size }: { session: BrowserSession; act: Act; size: { width: number; height: number } }) {
  const now = useRef({ session, act, size }); now.current = { session, act, size }
  const responder = useMemo(() => {
    let moved = false, x = 0, y = 0, place = { x: 0, y: 0 }
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true, onMoveShouldSetPanResponder: () => true, onPanResponderTerminationRequest: () => true,
      onPanResponderGrant: ({ nativeEvent }) => {
        const { session, size } = now.current
        moved = false; x = nativeEvent.pageX; y = nativeEvent.pageY; place = onPage(session, nativeEvent.locationX / size.width, nativeEvent.locationY / size.height)
      },
      onPanResponderMove: ({ nativeEvent }) => {
        if (nativeEvent.touches.length > 1 || !moved && Math.hypot(nativeEvent.pageX - x, nativeEvent.pageY - y) < 8) return
        const { session, act, size } = now.current, scale = session.width / size.width
        moved = true
        act([{ type: 'input_mouse', eventType: 'mouseWheel', ...place, deltaX: (x - nativeEvent.pageX) * scale, deltaY: (y - nativeEvent.pageY) * scale }])
        x = nativeEvent.pageX; y = nativeEvent.pageY
      },
      onPanResponderRelease: () => { if (!moved) now.current.act(click(place.x, place.y)) },
    })
  }, [])
  return <View testID="browser-page" style={StyleSheet.absoluteFill} {...responder.panHandlers} />
}

const keys: [BrowserPress, string, ReactNode][] = [['Tab', 'Tab', <Text style={{ color: ink, fontSize: 14, fontWeight: '600' }}>Tab</Text>], ['Enter', 'Enter', <CornerDownLeft size={19} color={ink} />], ['Backspace', '', <Delete size={19} color={ink} />],
  ['ArrowLeft', '←', <ArrowLeft size={19} color={ink} />], ['ArrowUp', '↑', <ArrowUp size={19} color={ink} />], ['ArrowDown', '↓', <ArrowDown size={19} color={ink} />], ['ArrowRight', '→', <ArrowRight size={19} color={ink} />]]
/** The phone's keyboard, and the keys that it does not have. */
export function TakenKeys({ act }: { act: Act }) {
  const { language } = useLocale(), field = useRef<ComponentRef<typeof TextInput>>(null), typing = useRef(new Typing()).current, [text, setText] = useState('')
  const reset = () => { typing.text = ''; setText('') }
  const pressed = (key: BrowserPress) => { reset(); act(press(key)) }
  return <View style={styles.keys}>
    <Pressable testID="browser-keyboard" accessibilityRole="button" accessibilityLabel={browserText(language, 'keys')} onPress={() => { reset(); field.current?.blur(); setTimeout(() => field.current?.focus(), 30) }} style={({ pressed }) => [styles.key, styles.board, pressed && { opacity: .6 }]}><KeyboardIcon size={20} color="#ffffff" /></Pressable>
    {keys.map(([key, name, face]) => <Pressable key={key} accessibilityRole="button" accessibilityLabel={name || browserText(language, 'erase')} onPress={() => pressed(key)} style={({ pressed }) => [styles.key, pressed && { opacity: .6 }]}>{face}</Pressable>)}
    {/* What is typed goes on to the page. Nobody sees this field. As a password field that can be read, Android's keyboards
        neither suggest nor learn words in it. */}
    <TextInput ref={field} testID="browser-typing" accessibilityLabel={browserText(language, 'type')} value={text} caretHidden keyboardType={Platform.OS === 'android' ? 'visible-password' : 'default'} autoCapitalize="none" autoComplete="off" autoCorrect={false} spellCheck={false} importantForAutofill="no" textContentType="none" submitBehavior="submit" style={styles.field}
      onChangeText={next => { setText(next); act(typing.change(next)) }} onSubmitEditing={() => pressed('Enter')}
      onKeyPress={({ nativeEvent: { key } }) => { if (key === 'Backspace' && !typing.text) act(press('Backspace')) }} />
  </View>
}
const styles = StyleSheet.create({
  keys: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 8, backgroundColor: '#fff' },
  key: { flex: 1, maxWidth: 52, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#eceef0' }, board: { backgroundColor: '#2f7cf6' },
  field: { position: 'absolute', left: 0, bottom: 0, width: 1, height: 1, padding: 0, opacity: 0 },
})
