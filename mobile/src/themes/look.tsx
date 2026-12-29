import { createContext, useContext, useState, type ReactNode } from 'react'
import { Image, StyleSheet, View, type ViewStyle } from 'react-native'
import { LinearGradient } from 'expo-linear-gradient'
import type { Drawn } from '../../../frontend/src/themes/useChatThemes'
import type { Controller } from '../api'
import { dark } from '../theme'

export const mode = dark ? 'dark' : 'light'
/** The look of the chat around it, or nothing for the standard one. Its colours are made for light and dark, so they are used as they are. */
export const LookContext = createContext<Drawn | undefined>(undefined)

/** The ground of what Kami says and of its cards. */
export function useKamiGround(): { backgroundColor: string } | undefined {
  const kami = useContext(LookContext)?.paint.kami
  return kami ? { backgroundColor: kami } : undefined
}
/** Over a picture, words that stand in no bubble need a ground of their own. */
export function useWordGround(): ViewStyle | undefined {
  const kami = useContext(LookContext)?.paint.kami
  return kami ? { backgroundColor: kami + 'e6', borderRadius: 14, paddingHorizontal: 12 } : undefined
}

/** The size of a pattern in a chat, and in the small picture of a theme. */
const tileInChat = 400, tileInSample = 160

/** What lies behind a chat, or in the small picture of a theme. It fills the view around it. */
export function Wallpaper({ look: { theme, paint }, api, sample }: { look: Drawn; api: Controller; sample?: boolean }) {
  const [size, setSize] = useState({ width: 0, height: 0 }), tile = sample ? tileInSample : tileInChat
  const night = dark ? theme?.darkPicture : undefined, picture = night ?? theme?.picture
  const source = picture ? { uri: api.profile.server + picture, headers: api.headers } : undefined
  const pieces: ReactNode[] = []
  if (source && theme?.fit === 'tile' && size.width) {
    const across = Math.ceil(size.width / tile), left = (size.width - across * tile) / 2
    for (let at = 0; at < across * Math.ceil(size.height / tile); at++) pieces.push(<Image key={at} source={source} fadeDuration={0} tintColor={paint.ink} style={{ position: 'absolute', left: left + at % across * tile, top: Math.floor(at / across) * tile, width: tile, height: tile, opacity: paint.inkOpacity }} />)
  }
  return <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]} onLayout={({ nativeEvent: { layout } }) => setSize({ width: layout.width, height: layout.height })}>
    <LinearGradient colors={paint.ground} start={{ x: 0, y: 0 }} end={{ x: .4, y: 1 }} style={StyleSheet.absoluteFill} />
    {source && theme?.fit === 'cover' && <>
      <Image key={picture} source={source} resizeMode="cover" fadeDuration={sample ? 0 : 200} style={StyleSheet.absoluteFill} />
      {dark && !night && <View style={[StyleSheet.absoluteFill, { backgroundColor: paint.ground[1], opacity: .62 }]} />}
    </>}
    {pieces}
  </View>
}
