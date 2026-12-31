import { useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { File } from 'expo-file-system'
import * as Photos from 'expo-image-picker'
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import { ImagePlus, Sparkles } from 'lucide-react-native'
import { themePaint } from '../../../frontend/src/themes/paint'
import type { ChatLook } from '../../../frontend/src/themes/store'
import { themeColours, useThemePicker } from '../../../frontend/src/themes/useThemePicker'
import { themeName, themeText, type ThemeWord } from '../../../frontend/src/themes/words'
import type { Controller } from '../api'
import { useLocale } from '../locale'
import { useChief } from '../Bit'
import { accent, Button, edge, Hint, ink, muted, s, Sheet, userBubble, wash } from '../ui'
import { mode, Wallpaper } from './look'

/** A photo as the Host can read it, no larger than a chat needs. */
async function pickPhoto() {
  const picked = await Photos.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 })
  const asset = picked.canceled ? undefined : picked.assets[0]
  if (!asset) return
  const work = ImageManipulator.manipulate(asset.uri), most = 2000
  if (Math.max(asset.width, asset.height) > most) work.resize(asset.width > asset.height ? { width: most } : { height: most })
  const file = new File((await (await work.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: .9 })).uri)
  try { return await file.bytes() as Uint8Array<ArrayBuffer> } finally { file.delete() }
}

/** The looks in a row below the chat, which shows each of them while it is chosen. */
export function ThemeSheet({ api, chat, topicChat, close, onMake }: { api: Controller; chat: string; topicChat?: string; close: () => void; onMake: (text: string) => void }) {
  const { t, language } = useLocale(), say = (word: ThemeWord, name?: string) => themeText(language, word, name)
  return <Sheet clear title={say('title')} onClose={close}>{dismiss => <Looks api={api} chat={chat} topicChat={topicChat} close={() => dismiss(() => {})} onMake={() => dismiss(() => onMake(say('ask')))} say={say} name={theme => themeName(language, theme)} colourName={name => t(name)} />}</Sheet>
}

function Looks({ api, chat, topicChat, close, onMake, say, name, colourName }: { api: Controller; chat: string; topicChat?: string; close: () => void; onMake: () => void; say: (word: ThemeWord, name?: string) => string; name: (theme: { slug: string; name: string; own?: boolean }) => string; colourName: (name: string) => string }) {
  const { accentStrength } = useChief(), picker = useThemePicker(chat, topicChat, close), { theme, colour, busy } = picker
  const [asked, setAsked] = useState<string>(), removing = !!theme && asked === theme.slug
  const tile = (key: string, label: string, look: ChatLook | undefined, chosen: boolean, pick: () => void) => {
    const paint = look && themePaint(look.colour, mode, accentStrength)
    return <Pressable key={key} accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ checked: chosen }} onPress={pick} style={({ pressed }) => [styles.tile, pressed && s.pressed]}>
      <View style={[styles.ring, chosen && styles.chosen]}><View style={styles.sample}>
        {paint && <Wallpaper sample api={api} look={{ paint, theme: look.theme }} />}
        <View style={[styles.kami, paint && { backgroundColor: paint.kami }]} /><View style={[styles.own, paint && { backgroundColor: paint.bubble }]} />
      </View></View>
      <Text numberOfLines={1} style={[styles.name, chosen && styles.nameChosen]}>{label}</Text>
    </Pressable>
  }
  const dot = (key: string, value: string, label: string, chosen: boolean, pick: () => void) => <Pressable key={key} accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ checked: chosen }} hitSlop={4} onPress={pick}
    style={[styles.dotRing, chosen && styles.chosen]}><View style={[styles.dot, { backgroundColor: value }]} /></Pressable>
  const started = picker.list.indexOf(theme!)
  return <View style={styles.body}>
    <View style={styles.make}>
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => void picker.add(pickPhoto, say('mine'))} style={({ pressed }) => [styles.makeButton, pressed && s.pressed]}><ImagePlus size={18} color={accent} /><Text numberOfLines={1} style={styles.makeText}>{say('photo')}</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={onMake} style={({ pressed }) => [styles.makeButton, pressed && s.pressed]}><Sparkles size={18} color={accent} /><Text numberOfLines={1} style={styles.makeText}>{say('make')}</Text></Pressable>
    </View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.row} contentContainerStyle={styles.tiles} contentOffset={{ x: Math.max(0, (started + picker.tiles.length - 1) * (tileWidth + tileGap)), y: 0 }}>
      {picker.tiles.map(kind => tile(kind, say(kind), kind === 'likeTopic' ? picker.inherited : undefined, picker.tile === kind, () => picker.pickTile(kind)))}
      {picker.list.map(item => tile('theme/' + item.slug, name(item), { colour: item === theme && colour || item.color, theme: item }, item === theme, () => picker.pickTheme(item)))}
    </ScrollView>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.row} contentContainerStyle={styles.dots}>
      {theme && dot('own', theme.color, say('own'), !colour, () => picker.pickColour())}
      {themeColours.map(item => dot(item.colour, item.colour, colourName(item.name), colour === item.colour, () => picker.pickColour(item.colour)))}
    </ScrollView>
    {picker.failed && <Hint error>{say(picker.failed)}</Hint>}
    {removing ? <><Hint>{say('removeAsk', theme.name)}</Hint><View style={styles.foot}>
      <Button label={say('cancel')} onPress={() => setAsked(undefined)} /><Button dangerTone label={say('remove')} busy={busy} onPress={() => void picker.remove()} />
    </View></> : <View style={styles.foot}>
      {theme?.own ? <Pressable accessibilityRole="button" disabled={busy} onPress={() => setAsked(theme.slug)} style={styles.remove}><Text style={s.caption}>{say('remove')}</Text></Pressable> : topicChat === chat && <Text style={[s.meta, { flex: 1 }]}>{say('topicToo')}</Text>}
      {busy && <ActivityIndicator color={accent} />}
      <Button primary label={say('apply')} disabled={busy || !picker.changed} onPress={() => void picker.apply()} />
    </View>}
  </View>
}

const tileWidth = 92, tileGap = 8
const styles = StyleSheet.create({
  body: { gap: 14, paddingTop: 4 },
  make: { flexDirection: 'row', gap: 10 },
  makeButton: { flex: 1, minHeight: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 10, borderRadius: 15, backgroundColor: wash },
  makeText: { flexShrink: 1, color: ink, fontSize: 14, fontWeight: '600' },
  // The rows go from edge to edge of the sheet.
  row: { marginHorizontal: -16, flexGrow: 0 },
  tiles: { paddingHorizontal: 13, gap: tileGap }, tile: { width: tileWidth, gap: 5 },
  ring: { padding: 2, borderRadius: 19, borderWidth: 2, borderColor: 'transparent' }, chosen: { borderColor: ink },
  sample: { height: 122, justifyContent: 'flex-end', gap: 6, padding: 8, overflow: 'hidden', borderRadius: 14, backgroundColor: '#fff', borderWidth: StyleSheet.hairlineWidth, borderColor: edge },
  kami: { width: '64%', height: 17, borderRadius: 8, backgroundColor: '#e9ebeb' }, own: { alignSelf: 'flex-end', width: '52%', height: 17, borderRadius: 8, backgroundColor: userBubble },
  name: { color: muted, fontSize: 12, lineHeight: 17, textAlign: 'center' }, nameChosen: { color: ink, fontWeight: '600' },
  dots: { paddingHorizontal: 14, gap: 6 }, dotRing: { padding: 2, borderRadius: 20, borderWidth: 2, borderColor: 'transparent' }, dot: { width: 30, height: 30, borderRadius: 15 },
  foot: { minHeight: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 12 },
  remove: { minHeight: 44, justifyContent: 'center', marginRight: 'auto', paddingHorizontal: 4 },
})
