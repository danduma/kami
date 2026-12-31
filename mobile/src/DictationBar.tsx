import { useEffect, useState, type ReactNode } from 'react'
import { ActivityIndicator, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native'
import { ArrowUp, RotateCw, Square, X } from 'lucide-react-native'
import Svg, { Path } from 'react-native-svg'
import { follow, type VoiceLevels } from '../../frontend/src/chat/voiceLevels'
import { composerStyles } from './ChatComposer'
import { useLocale } from './locale'
import { IconButton, ink, muted, s, useReducedMotion } from './ui'

const step = 5, thick = 2.5

/** The voice as it is recorded, moving to the left. Keep frontend/src/chat/Waveform.tsx in step. */
export function Waveform({ levels, still = false, style }: { levels: VoiceLevels; still?: boolean; style?: StyleProp<ViewStyle> }) {
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 }), [shown, setShown] = useState(levels.total)
  const calm = useReducedMotion()
  useEffect(() => {
    if (still) return
    let before = performance.now(), at = levels.total, frame = 0
    const draw = () => {
      const now = performance.now()
      if (now - before > 30) { // Half of the frames look as smooth and leave the phone cooler.
        at = follow(at, levels.total, (now - before) / 1000); before = now
        setShown(calm ? Math.floor(at) : at)
      }
      frame = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [levels, still, calm])
  let bars = ''
  const newest = Math.floor(shown), middle = height / 2
  for (let i = 0, x = width - thick - (shown - newest) * step; x > thick; i++, x -= step) {
    const half = Math.max(0.1, levels.at(newest - 1 - i) * (height - thick) / 2)
    bars += `M${x.toFixed(1)} ${(middle - half).toFixed(1)}V${(middle + half).toFixed(1)}`
  }
  return <View style={[styles.waveform, style, still && { opacity: 0.45 }]} onLayout={event => setSize(event.nativeEvent.layout)} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    {!!bars && <Svg width={width} height={height}><Path d={bars} stroke={muted} strokeWidth={thick} strokeLinecap="round" /></Svg>}
  </View>
}

/** Takes the place of the message box while a recording is made and turned into text. */
export function DictationBar({ levels, working, waiting, failed, sends, text, above, cancel, stop, send }: { /** Lies in the box over the text. */ above?: ReactNode; levels: VoiceLevels; working: boolean; /** The server is away. */ waiting: boolean; /** It could not become text; stop tries again. */ failed: boolean; /** It goes out once it is text. */ sends: boolean; text: string; cancel: () => void; stop: () => void; send: () => void }) {
  const { t } = useLocale()
  return <View style={composerStyles.composer}>{above}
    {!!text && <Text numberOfLines={5} ellipsizeMode="head" style={[s.body, { paddingHorizontal: 10, paddingVertical: 8 }]}>{text}</Text>}
    {waiting && <Text accessibilityLiveRegion="polite" style={[s.meta, { paddingHorizontal: 10, paddingTop: 6 }]}>{t('Waiting for the server. Your recording is kept.')}</Text>}
    <View style={composerStyles.toolbar}>
      <IconButton label={t('Cancel')} style={composerStyles.toolButton} onPress={cancel}><X size={21} color={ink} /></IconButton>
      <Waveform levels={levels} still={working || failed} />
      <IconButton label={t(failed ? 'Try again' : working ? 'Transcribing…' : 'Stop dictation')} disabled={working} style={composerStyles.toolButton} onPress={stop}>{working ? <ActivityIndicator color={ink} /> : failed ? <RotateCw size={19} color={ink} /> : <Square fill={ink} size={14} color={ink} />}</IconButton>
      <IconButton label={t('Send message')} disabled={working && sends} style={composerStyles.send} onPress={send}><ArrowUp size={21} color="#fff" strokeWidth={2.6} /></IconButton>
    </View>
  </View>
}

const styles = StyleSheet.create({ waveform: { flex: 1, height: 32, overflow: 'hidden' } })
