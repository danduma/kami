import { useMemo, useRef, useState } from 'react'
import { PanResponder, StyleSheet, Text, View } from 'react-native'
import { useLocale } from './locale'
import { accent, muted } from './palette'
import { s } from './ui'
import { surfaces } from './theme'

export type EffortStop = { value: string; label: string }

/** The effort as a slider on one row, each level named under its stop. A drag chooses when it ends, and `onMove` hears where it is until then. */
export function EffortSlider({ label, value, options, disabled = false, onMove, onChange }: { label: string; value: string; options: EffortStop[]; disabled?: boolean; onMove?: (value?: string) => void; onChange: (value: string) => void }) {
  const { t } = useLocale()
  const [width, setWidth] = useState(0), [moving, setMoving] = useState<number>()
  const count = options.length, chosen = Math.max(0, options.findIndex(option => option.value === value)), shown = moving ?? chosen
  // The handlers are made once, so they read the newest values from here.
  const latest = useRef({ width, count, chosen, disabled, options, value, onMove, onChange, start: 0, at: 0 })
  Object.assign(latest.current, { width, count, chosen, disabled, options, value, onMove, onChange })
  const responder = useMemo(() => {
    const stopAt = (x: number) => { const { width, count } = latest.current; return Math.max(0, Math.min(count - 1, Math.floor(x / Math.max(1, width) * count))) }
    const show = (at?: number) => { const { options, onMove } = latest.current; setMoving(at); onMove?.(at === undefined ? undefined : options[at]?.value) }
    const move = (x: number) => { latest.current.at = stopAt(x); show(latest.current.at) }
    return PanResponder.create({
      onStartShouldSetPanResponder: () => !latest.current.disabled,
      onMoveShouldSetPanResponder: () => !latest.current.disabled,
      // The sheet around it must not take the drag over.
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,
      onPanResponderGrant: event => { latest.current.start = event.nativeEvent.locationX; move(latest.current.start) },
      onPanResponderMove: (_, gesture) => move(latest.current.start + gesture.dx),
      onPanResponderRelease: () => {
        const { options, at, value, onChange } = latest.current
        show(undefined)
        if (options[at] && options[at].value !== value) onChange(options[at].value)
      },
      onPanResponderTerminate: () => show(undefined),
    })
  }, [])
  if (!count) return null
  const center = (index: number) => (index + 0.5) / count * width
  function step(by: number) {
    const next = options[Math.max(0, Math.min(count - 1, chosen + by))]
    if (!disabled && next.value !== value) onChange(next.value)
  }
  return <View style={[s.fieldWrap, disabled && s.disabled]}>
    <Text style={s.caption}>{t(label)}</Text>
    <View accessible accessibilityRole="adjustable" accessibilityLabel={t(label)} accessibilityValue={{ min: 0, max: count - 1, now: chosen, text: options[chosen]?.label }}
      accessibilityState={{ disabled }} accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={event => step(event.nativeEvent.actionName === 'increment' ? 1 : -1)}
      onLayout={event => setWidth(event.nativeEvent.layout.width)} {...responder.panHandlers}>
      <View pointerEvents="none" style={styles.track}>
        {width > 0 && <>
          <View style={[styles.rail, { left: center(0), width: center(count - 1) - center(0) }]} />
          <View style={[styles.rail, styles.fill, { left: center(0), width: center(shown) - center(0) }]} />
          {options.map((option, index) => <View key={option.value} style={[styles.stop, { left: center(index) - 4 }, index <= shown && styles.on]} />)}
          <View style={[styles.thumb, { left: center(shown) - 12 }, moving !== undefined && { transform: [{ scale: 1.12 }] }]} />
        </>}
      </View>
      <View pointerEvents="none" style={styles.names}>
        {options.map((option, index) => <Text key={option.value} numberOfLines={2} style={[styles.name, index === shown && styles.chosen]}>{option.label}</Text>)}
      </View>
    </View>
  </View>
}

const styles = StyleSheet.create({
  track: { height: 30, justifyContent: 'center' },
  rail: { position: 'absolute', top: 13, height: 4, borderRadius: 2, backgroundColor: muted, opacity: 0.3 },
  fill: { backgroundColor: accent, opacity: 1 },
  stop: { position: 'absolute', top: 11, width: 8, height: 8, borderRadius: 4, backgroundColor: muted, opacity: 0.45 },
  on: { backgroundColor: accent, opacity: 1 },
  thumb: { position: 'absolute', top: 3, width: 24, height: 24, borderRadius: 12, borderWidth: 3, borderColor: surfaces.sheet, backgroundColor: accent, boxShadow: '0 1px 4px rgba(0,0,0,0.25)' },
  names: { flexDirection: 'row' },
  name: { flex: 1, paddingHorizontal: 1, color: muted, fontSize: 12, lineHeight: 15, textAlign: 'center' },
  chosen: { color: accent, fontWeight: '600' },
})
